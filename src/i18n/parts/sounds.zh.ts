import type { SOUNDS_EN } from "./sounds.en";

export const SOUNDS_ZH: Record<keyof typeof SOUNDS_EN, string> = {
  "sounds.check.title": "提示音没有了？",
  "sounds.check.sub": "检查提示音是否还在",
  "sounds.check.intro": "更新可能会清除提示音，例如耳机连接时的提示音。Studio 可以把两只耳机里存储的内容与原来的提示音进行比对。",
  "sounds.check.takeOut": "请将两只耳机从充电盒中取出，并放在一起。",
  "sounds.check.readsOnly": "检查只会读取，不会更改耳机上的任何内容。",
  "sounds.check.start": "检查提示音",
  "sounds.check.download": "正在获取原来的提示音…",
  "sounds.check.reading": "正在读取第 {bud} 只耳机（共 2 只）…",
  "sounds.check.wait": "这可能需要一些时间。请让两只耳机都留在充电盒外。",
  "sounds.check.stopped": "你已停止检查，因此没有结果。",

  "sounds.check.has.present": "提示音完整",
  "sounds.check.has.missing": "提示音已丢失",
  "sounds.check.has.damaged": "部分已损坏",
  "sounds.check.has.other": "另一套提示音",

  "sounds.check.present": "所有提示音都在",
  "sounds.check.presentBody": "两只耳机里的提示音与原来的完全一致，无需修复。",
  "sounds.check.stillQuiet": "还是听不到提示音？请打开“控制”，查看“{volume}”。它可能被调低了。",
  "sounds.check.stillQuietSend": "还是听不到提示音？请把结果发送给我们，以便我们查找其他原因。",
  "sounds.check.caseSwitch": "充电盒在“控制”里有自己的开关：“{switch}”。",
  "sounds.check.missing": "提示音已丢失",
  "sounds.check.missingOne": "有一只耳机的提示音已丢失",
  "sounds.check.missingBody": "很可能是某次更新清除了它们。没有提示音也能听音乐和通话。",
  "sounds.check.damaged": "部分提示音已损坏",
  "sounds.check.damagedBody": "提示音的列表还在，但并非每个都存储正确。某个提示音可能听不到，或者听起来不对。",
  "sounds.check.other": "这是另一套提示音",
  "sounds.check.otherOne": "有一只耳机的提示音不同",
  "sounds.check.otherBody": "耳机里有提示音，但不是 Studio 认识的那些。这不一定是故障。如果你能听到，就无需处理。如果听不到，请把结果发送给我们。",
  "sounds.check.unsure": "Studio 无法判断",

  "sounds.check.outlook": "还能恢复吗？",
  "sounds.check.outlookBody":
    "Studio 很可能可以恢复它们。但这还没有在真实耳机上试过，所以这里暂不提供。",
  "sounds.check.outlookSend":
    "请把结果发送给我们。可以试用时，Studio 会在“{reports}”中告诉你。如果你留下 GitHub 用户名，我们也可以在 GitHub 上联系你。反馈会在 {days} 天后删除。如果到那时还没有消息，请重新检查并再次发送结果。",
  "sounds.check.why.model": "这副耳机报告的不是此检查所适用的型号，因此 Studio 没有比对它的提示音。",
  "sounds.check.why.layout": "这副耳机的存储布局与 Studio 预期的不同，因此结果不可靠。",
  "sounds.check.why.sides":
    "两只耳机都报告自己是左侧，或都报告自己是右侧。可能是其中一只替另一只作了回答，因此结果不可靠。请将两只耳机从充电盒中取出，然后重新检查。如果再次出现，请把结果发送给我们。",
  "sounds.check.why.update":
    "耳机里还有一条关于更新未完成的记录，或者 Studio 无法读取该记录。在弄清原因之前，Studio 不会改动这副耳机。",
  "sounds.check.why.updateOnly":
    "另外还有一点：耳机里有一条关于更新未完成的记录，或者 Studio 无法读取该记录。",
  "sounds.check.why.other":
    "有一只耳机里的提示音不是 Studio 认识的那一套。在弄清原因之前，Studio 不会改动这两只耳机。",
  "sounds.check.sendWhy": "请把结果发送给我们，以便我们查明原因。",
  "sounds.check.send": "发送结果",
  "sounds.check.sendAgain": "再次发送",
  "sounds.check.sent": "你已发送此结果",
  "sounds.check.sentBody":
    "你的反馈编号是 {id}。如果有新消息，Studio 会在“{reports}”中显示。反馈会在 {days} 天后删除。如果到那时还没有消息，请重新检查并再次发送结果。",
  "sounds.check.sentUnlisted":
    "你的反馈编号是 {id}。在 AirReps Discord 或 r/AirReps 提到这个编号，我们就能马上找到你的反馈。",

  "sounds.check.failed": "检查没有完成",
  "sounds.check.err.linkDropped": "还没有得到结果，连接就断开了。请重新连接，然后重新开始检查。",
  "sounds.check.err.silent": "已连接的耳机没有回应。请将两只耳机从充电盒中取出，然后重新检查。",
  "sounds.check.err.otherSilent": "另一只耳机没有回应。请将两只耳机从充电盒中取出并放在一起，然后重新检查。",
  "sounds.check.err.refused": "耳机不允许 Studio 读取其存储内容。请断开连接，重新连接后再检查一次。",

  "sounds.check.report": "提示音检查结果：{result}。",
  "sounds.check.reportRow": "提示音检查",
  "sounds.check.reportValue":
    "每只耳机的结果，以及固件版本、芯片和存储区域的位置。不含序列号或地址。",
  "sounds.check.offer": "提示音已经没有了？Studio 可以检查它们是否还在耳机里。",
  "sounds.check.open": "打开检查",
  "sounds.check.see": "查看结果",
  "sounds.check.help": "耳机没有提示音",
  "sounds.check.helpAnswer": "对于你的型号，更新可能会清除提示音。Studio 可以检查它们是否还在，不会更改任何内容。",

  "sounds.checking": "正在检查两只耳机的提示音…",
  "sounds.saving": "正在保存当前内容的副本：{percent}%",
  "sounds.writing": "正在把提示音写入第 {bud} 只耳机（共 2 只）…",
  "sounds.comparing": "正在把两只耳机的提示音与原来的进行比对…",
  "sounds.done": "两只耳机的提示音都已完整恢复。",
  "sounds.err.stopped": "已停止。还没写完的那只耳机在修复完成之前不会有提示音。重新开始后，Studio 会继续写入缺少的部分。",
  "sounds.err.linkDropped": "蓝牙连接已断开。请重新连接，然后重新开始。Studio 会继续写入缺少的部分。",
  "sounds.err.silent": "已连接的耳机没有回应。请将两只耳机从充电盒中取出，重新连接，然后重新开始。Studio 会继续写入缺少的部分。",
  "sounds.err.otherSilent": "另一只耳机没有回应。请将两只耳机从充电盒中取出并放在一起，然后重新开始。Studio 会继续写入缺少的部分。",
  "sounds.err.needBoth": "此操作需要两只耳机。请将两只耳机从充电盒中取出，等到两只的电量都显示出来。",
  "sounds.err.refused": "耳机拒绝了其中一步，因此 Studio 已停止。请重新连接，然后重新开始。如果再次出现，请发送反馈。",
  "sounds.err.mismatch": "部分提示音没有正确写入。耳机可以使用，但可能没有提示音。请重新连接，然后重新开始。如果再次出现，请发送反馈。",
  "sounds.err.inCase": "有一只耳机正在充电盒中充电。请把两只都取出。没有写入任何内容。",
  "sounds.err.batteryUnknown": "Studio 无法读取两只耳机的电量。请将两只耳机从充电盒中取出后重试。没有写入任何内容。",
  "sounds.err.batteryLow":
    "电量过低：{lowest}%。请把两只耳机都充到至少 {needed}%。没有写入任何内容。",
  "sounds.err.file": "提示音文件与 Studio 预期的不一致，因此没有使用。请重新加载页面，然后重试。",
  "sounds.err.download": "无法下载提示音文件。请检查网络连接后重试。",
  "sounds.refuse.model":
    "Studio 只能为 S52 版本的耳机恢复提示音，而这副耳机报告的不是该版本。没有写入任何内容。",
  "sounds.refuse.layout": "这副耳机的存储布局与 Studio 预期的不同，因此 Studio 不会写入。没有写入任何内容。",
  "sounds.refuse.update":
    "这副耳机报告有未完成的更新，或者 Studio 无法读取更新状态。没有写入任何内容。",
  "sounds.refuse.other": "这副耳机已经有提示音，但不是 Studio 认识的那些。Studio 不会改动它们。没有写入任何内容。",
  "sounds.refuse.sides": "两只耳机都报告自己是左侧，或都报告自己是右侧，Studio 无法区分它们。没有写入任何内容。",
};
