import { useState } from "react";
import { Segmented, Subpage, type SegOption } from "../components/ui";
import { FirmwareDumper } from "../device/lab/FirmwareDumper";
import { NodPanel } from "../device/lab/NodPanel";
import { NvkeyInspector } from "../device/lab/NvkeyInspector";
import { PacketConsole, usePacketView } from "../device/lab/PacketConsole";
import { useI18n } from "../i18n";
import { useSession } from "../session";
import { useMediaQuery } from "../useMediaQuery";
import { cx } from "../util";

type Tool = "firmware" | "values" | "packets";

/** For modders. Protocol names, keys and addresses are the point here, so they are always shown. */
export function LabTab() {
  const { setTab } = useSession();
  const { t } = useI18n();
  const wide = useMediaQuery("(min-width: 1024px)");
  const [tool, setTool] = useState<Tool>("firmware");
  const packets = usePacketView();
  const tools: SegOption<Tool>[] = [
    { value: "firmware", label: t("lab.tool.firmware") },
    { value: "values", label: t("lab.tool.values") },
    { value: "packets", label: t("lab.tool.packets") },
  ];
  // Hidden, not removed: a running read goes on, and what was typed stays.
  const only = (id: Tool) => (wide || tool === id ? "min-w-0" : "hidden");
  return (
    <Subpage
      title={t("lab.title")}
      intro={t("lab.subtitle")}
      onBack={() => setTab("identity")}
      backLabel={t("tabs.device")}
    >
      <NodPanel />
      {!wide && <Segmented label={t("lab.tool.aria")} options={tools} value={tool} onChange={setTool} />}
      <div className={cx("grid grid-cols-1 items-start gap-3 sm:gap-5 xl:grid-cols-2", !wide && tool === "packets" && "hidden")}>
        <div className={only("firmware")}>
          <FirmwareDumper />
        </div>
        <div className={only("values")}>
          <NvkeyInspector />
        </div>
      </div>
      {/* Removed while hidden, so that it starts at the newest packet when it appears. */}
      {(wide || tool === "packets") && <PacketConsole view={packets} />}
    </Subpage>
  );
}
