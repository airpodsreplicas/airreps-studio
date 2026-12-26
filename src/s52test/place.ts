import type { TabId } from "../navigation";

/** `?tab=identity&section=s52test` */
export const TEST_PLACE = { tab: "identity", section: "s52test" } as const;

export const isTestPage = (tab: TabId, section: string | null): boolean =>
  tab === TEST_PLACE.tab && section === TEST_PLACE.section;
