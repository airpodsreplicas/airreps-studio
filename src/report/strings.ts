/**
 * English and Simplified Chinese strings for "Report a problem".
 *
 * Spread into the main dictionaries in `src/i18n.tsx`, so they are typed as
 * `MessageKey`s and covered by the en/zh parity test like every other string.
 */

export const REPORT_EN = {
  "report.open": "Report a problem",
  "report.openShort": "Report",
  "report.reportThis": "Report this problem",
  "report.title": "Report a problem",
  "report.intro":
    "Tell us what went wrong. Your report goes straight to the people who build Studio.",

  "report.categoryLabel": "What kind of problem is it?",
  "report.cat.connect": "Won’t connect",
  "report.cat.connectHint": "Can’t find or connect my earbuds",
  "report.cat.firmware": "Firmware update",
  "report.cat.firmwareHint": "Failed, got stuck, or a bud went dead",
  "report.cat.settings": "A setting or control",
  "report.cat.settingsHint": "Doesn’t save or doesn’t do anything",
  "report.cat.sound": "Sound or EQ",
  "report.cat.soundHint": "Audio, noise cancelling or equalizer",
  "report.cat.app": "The app itself",
  "report.cat.appHint": "Looks broken, froze or crashed",
  "report.cat.other": "Something else",
  "report.cat.otherHint": "Anything that doesn’t fit above",

  "report.descLabel": "What happened?",
  "report.descHint": "A sentence or two is enough: what you did, and what you expected.",
  "report.descPlaceholder.connect":
    "Example: Chrome’s list never shows my AirPods Pro 3, even with the case open.",
  "report.descPlaceholder.firmware":
    "Example: The update stopped at 40% and now the right bud won’t turn on.",
  "report.descPlaceholder.settings":
    "Example: I turn on the iOS popup, but it is off again after I reconnect.",
  "report.descPlaceholder.sound":
    "Example: After saving my EQ the left bud sounds much quieter.",
  "report.descPlaceholder.app":
    "Example: The Firmware tab is blank after I pick a file.",
  "report.descPlaceholder.other": "Example: What you did, and what happened instead.",

  "report.contactLabel": "How can we reach you?",
  "report.optional": "Optional",
  "report.contactPlaceholder": "Discord or Reddit username",
  "report.contactHint": "Only if you’d like a reply. Leave it empty to stay anonymous.",

  "report.includedTitle": "Sent with your report",
  "report.includedHint":
    "Collected automatically so we can find the cause without asking you for it.",
  "report.row.app": "Studio",
  "report.row.browser": "Browser",
  "report.row.connection": "Connection",
  "report.row.device": "Earbuds",
  "report.row.firmware": "Firmware",
  "report.row.battery": "Battery",
  "report.row.settings": "Settings",
  "report.row.identityCheck": "iPhone identity check",
  "report.row.maxLayout": "Max flash layout",
  "report.row.activity": "Recent activity",
  "report.value.notConnected": "Not connected",
  "report.value.notConnectedAfter": "Not connected (last tried: {family})",
  "report.value.demo": "Demo mode (simulated earbuds)",
  "report.value.partner": "partner {version}",
  "report.value.settingsIncluded": "Current values of {count} settings",
  "report.value.identityCheck":
    "Your last result: which records are stored and how long each is, the mode and the model number. No serial numbers.",
  "report.value.maxLayoutOk":
    "Your last layout check (passed): partition offsets and sizes, firmware version and chip. No serial numbers or addresses.",
  "report.value.maxLayoutFailed":
    "Your last layout check (did not pass): partition offsets and sizes, firmware version and chip. If the boot area wasn't recognised, also its first bytes (a partition list, not user data). No serial numbers or addresses.",
  "report.value.activity": "Log lines: {lines}, errors: {errors}",
  "report.value.activityEmpty": "Nothing recorded yet",
  "report.value.lastError": "Last error: {message}",
  "report.maskedNote":
    "Bluetooth addresses and serial numbers are masked in your browser before anything is sent.",
  "report.maskedCount": "{count} masked in this report.",
  "report.previewShow": "See exactly what will be sent",
  "report.previewHide": "Hide the details",
  "report.previewAria": "Full report as it will be sent",
  "report.previewCopy": "Copy",

  "report.extrasTitle": "Add more, if it helps",
  "report.screenshotLabel": "Attach a screenshot or photo",
  "report.screenshotHint":
    "An image that shows the problem. Location and camera details are removed before it is sent.",
  "report.screenshotChoose": "Choose image",
  "report.screenshotChange": "Choose another",
  "report.screenshotRemove": "Remove image",
  "report.screenshotReady": "Image ready ({size})",
  "report.screenshotFailed": "That file couldn’t be read as an image. Try a PNG or JPG.",
  "report.dumpLabel": "Include a read-only boot-region read",
  "report.dumpHint":
    "Reads the first {size} of the earbuds’ memory (bootloader and partition table) when you send. Takes about 20 seconds, changes nothing, and holds no serial number or settings.",
  "report.dumpLocked": "Unavailable while a firmware update is running.",
  "report.dumpFailedNote": "The boot-region read failed ({error}), so the report was sent without it.",

  "report.privacy":
    "Only the AirReps Studio maintainers can read your report. It is stored privately and deleted after {days} days.",

  "report.send": "Send report",
  "report.sending": "Sending…",
  "report.readingDump": "Reading boot region… {percent}%",
  "report.needCategory": "Choose the kind of problem first.",
  "report.needDescription": "Describe what happened in a few words.",

  "report.sentTitle": "Report sent",
  "report.sentBody":
    "Thank you. Keep this ID: mention it in the AirReps Discord or on r/AirReps and we can find your report straight away.",
  "report.idLabel": "Your report ID",
  "report.copyId": "Copy ID",
  "report.idCopied": "Copied",
  "report.sentNoReply":
    "We can’t reply inside Studio. If you left a username, we may message you there.",
  "report.sentKept": "Kept privately for {days} days",
  "report.done": "Done",
  "report.another": "Report something else",

  "report.failedTitle": "Your report wasn’t sent",
  "report.failed.offline": "You appear to be offline.",
  "report.failed.network": "The report server couldn’t be reached.",
  "report.failed.rateLimited":
    "Too many reports came from your connection today. Try again later.",
  "report.failed.tooLarge": "The report was too large. Remove the image and try again.",
  "report.failed.rejected": "The report server didn’t accept it.",
  "report.failed.server": "The report server had a problem.",
  "report.failedKept":
    "Nothing you typed is lost. Try again, or copy the report and post it in the AirReps Discord or on r/AirReps.",
  "report.retry": "Try again",
  "report.copyReport": "Copy report",
  "report.reportCopied": "Report copied",
  "report.downloadReport": "Download report file",
} as const;

export type ReportMessageKey = keyof typeof REPORT_EN;

export const REPORT_ZH: Record<ReportMessageKey, string> = {
  "report.open": "反馈问题",
  "report.openShort": "反馈",
  "report.reportThis": "反馈这个问题",
  "report.title": "反馈问题",
  "report.intro": "告诉我们哪里出了问题，反馈会直接发给 Studio 的开发者。",

  "report.categoryLabel": "遇到了哪类问题？",
  "report.cat.connect": "连接不上",
  "report.cat.connectHint": "找不到耳机或无法连接",
  "report.cat.firmware": "固件升级",
  "report.cat.firmwareHint": "升级失败、卡住，或耳机没反应了",
  "report.cat.settings": "某项设置或控制",
  "report.cat.settingsHint": "保存不了或不起作用",
  "report.cat.sound": "声音或均衡器",
  "report.cat.soundHint": "音质、降噪或 EQ 的问题",
  "report.cat.app": "网页本身",
  "report.cat.appHint": "显示异常、卡死或崩溃",
  "report.cat.other": "其他问题",
  "report.cat.otherHint": "以上都不符合",

  "report.descLabel": "发生了什么？",
  "report.descHint": "一两句话就够：你做了什么，本来期望看到什么。",
  "report.descPlaceholder.connect": "例如：打开充电仓后，Chrome 的设备列表里始终没有我的 AirPods Pro 3。",
  "report.descPlaceholder.firmware": "例如：升级到 40% 就停了，现在右耳开不了机。",
  "report.descPlaceholder.settings": "例如：我打开了 iOS 弹窗，但重新连接后又变回关闭。",
  "report.descPlaceholder.sound": "例如：保存 EQ 之后，左耳的声音明显变小了。",
  "report.descPlaceholder.app": "例如：选择文件后，固件页面一片空白。",
  "report.descPlaceholder.other": "例如：你做了什么，结果发生了什么。",

  "report.contactLabel": "怎么联系你？",
  "report.optional": "选填",
  "report.contactPlaceholder": "Discord 或 Reddit 用户名",
  "report.contactHint": "需要回复时再填写，留空即为匿名。",

  "report.includedTitle": "随反馈一起发送",
  "report.includedHint": "这些信息会自动收集，方便我们直接定位原因，不用再向你追问。",
  "report.row.app": "Studio",
  "report.row.browser": "浏览器",
  "report.row.connection": "连接方式",
  "report.row.device": "耳机",
  "report.row.firmware": "固件",
  "report.row.battery": "电量",
  "report.row.settings": "设置",
  "report.row.identityCheck": "iPhone 身份检查",
  "report.row.maxLayout": "Max 闪存布局",
  "report.row.activity": "最近操作",
  "report.value.notConnected": "未连接",
  "report.value.notConnectedAfter": "未连接（上次尝试：{family}）",
  "report.value.demo": "演示模式（模拟耳机）",
  "report.value.partner": "副耳 {version}",
  "report.value.settingsIncluded": "当前 {count} 项设置的取值",
  "report.value.identityCheck":
    "你最近一次的检查结果：每条记录是否存在及其长度、模式开关和型号代码，不含序列号。",
  "report.value.maxLayoutOk": "你最近一次的布局检查（已通过）：分区偏移与大小、固件版本和芯片，不含序列号或地址。",
  "report.value.maxLayoutFailed":
    "你最近一次的布局检查（未通过）：分区偏移与大小、固件版本和芯片；若未能识别启动区，还包括其开头的若干字节（分区列表，非用户数据）。不含序列号或地址。",
  "report.value.activity": "{lines} 条日志，{errors} 个错误",
  "report.value.activityEmpty": "暂无记录",
  "report.value.lastError": "最近的错误：{message}",
  "report.maskedNote": "蓝牙地址和序列号会先在你的浏览器里打码，然后才发送。",
  "report.maskedCount": "本次反馈已打码 {count} 处。",
  "report.previewShow": "查看将要发送的全部内容",
  "report.previewHide": "收起详情",
  "report.previewAria": "即将发送的完整反馈内容",
  "report.previewCopy": "复制",

  "report.extrasTitle": "还可以补充（选填）",
  "report.screenshotLabel": "附上一张截图或照片",
  "report.screenshotHint": "选一张能说明问题的图片。发送前会去除位置和相机信息。",
  "report.screenshotChoose": "选择图片",
  "report.screenshotChange": "换一张",
  "report.screenshotRemove": "移除图片",
  "report.screenshotReady": "图片已就绪（{size}）",
  "report.screenshotFailed": "无法读取这张图片，请换一张 PNG 或 JPG。",
  "report.dumpLabel": "附带只读的启动区数据",
  "report.dumpHint":
    "发送时读取耳机存储最前面的 {size}（引导程序和分区表），大约需要 20 秒。只读不写，不含序列号和设置。",
  "report.dumpLocked": "固件升级进行中，暂时无法读取。",
  "report.dumpFailedNote": "启动区读取失败（{error}），反馈已在不含该数据的情况下发送。",

  "report.privacy": "只有 AirReps Studio 的维护者能看到你的反馈。反馈会私密保存，{days} 天后自动删除。",

  "report.send": "发送反馈",
  "report.sending": "正在发送…",
  "report.readingDump": "正在读取启动区… {percent}%",
  "report.needCategory": "请先选择问题类型。",
  "report.needDescription": "请用几个字描述一下发生了什么。",

  "report.sentTitle": "反馈已发送",
  "report.sentBody": "谢谢你的反馈。请记下这个编号：在 AirReps Discord 或 r/AirReps 提到它，我们就能马上找到你的反馈。",
  "report.idLabel": "你的反馈编号",
  "report.copyId": "复制编号",
  "report.idCopied": "已复制",
  "report.sentNoReply": "我们无法在 Studio 里回复。如果你留了用户名，我们可能会在那里联系你。",
  "report.sentKept": "私密保存 {days} 天",
  "report.done": "完成",
  "report.another": "再反馈一个问题",

  "report.failedTitle": "反馈没有发送成功",
  "report.failed.offline": "你似乎处于离线状态。",
  "report.failed.network": "无法连接到反馈服务器。",
  "report.failed.rateLimited": "今天来自你网络的反馈太多了，请稍后再试。",
  "report.failed.tooLarge": "反馈内容过大，请移除图片后重试。",
  "report.failed.rejected": "反馈服务器没有接受这次提交。",
  "report.failed.server": "反馈服务器出了点问题。",
  "report.failedKept": "你填写的内容都还在。可以重试，或复制反馈内容发到 AirReps Discord 或 r/AirReps。",
  "report.retry": "重试",
  "report.copyReport": "复制反馈内容",
  "report.reportCopied": "反馈内容已复制",
  "report.downloadReport": "下载反馈文件",
};
