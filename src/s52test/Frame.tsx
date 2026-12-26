import { TriangleAlert } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { Button } from "../components/ui";
import { lazyView } from "../lazyView";
import { useSession } from "../session";
import { cx } from "../util";
import { isTestPage, TEST_PLACE } from "./place";
import { NORMAL_ADDRESS, TEXT } from "./texts";

// The switch itself instead of `S52_TEST`: only this way a normal build doesn't even read the page.
const S52TestPage = /* @__PURE__ */ lazyView(async () => (__S52_TEST__ ? (await import("./S52TestPage")).S52TestPage : () => null));

/** On every page: who this address is for, and the way to the test. */
function Banner({ onTestPage, start }: { onTestPage: boolean; start: boolean }) {
  const { setTab, fotaLock } = useSession();
  return (
    <aside
      lang="en"
      dir="ltr"
      data-s52-test
      className={cx("notice notice-warn flex-wrap items-center", start && "mt-3 sm:mt-5")}
      aria-label={TEXT.banner.title}
    >
      <div className="flex min-w-0 flex-[1_1_260px] items-start gap-3">
        <TriangleAlert size={17} aria-hidden className="mt-0.5 flex-none" />
        <div className="min-w-0">
          <p className="font-medium">{TEXT.banner.title}</p>
          <p className="text-[12.5px] leading-relaxed text-ink-2">
            {TEXT.banner.body}{" "}
            <a className="font-medium text-ink underline underline-offset-[3px]" href={NORMAL_ADDRESS}>
              {new URL(NORMAL_ADDRESS).host}
            </a>
          </p>
        </div>
      </div>
      {!onTestPage && (
        <Button className="flex-none" onClick={() => setTab(TEST_PLACE.tab, TEST_PLACE.section)}>
          {fotaLock ? TEXT.banner.back : TEXT.banner.open}
        </Button>
      )}
    </aside>
  );
}

/** Around every page of the build for the S52 volunteers. Nothing of it is in a normal build. */
export function S52TestFrame({ children }: { children: ReactNode }) {
  const { tab, section, session } = useSession();
  const onTestPage = isTestPage(tab, section);
  return (
    <>
      <Banner onTestPage={onTestPage} start={!session && tab === "home"} />
      <Suspense fallback={<div aria-hidden="true" className="card skeleton h-56" />}>{onTestPage ? <S52TestPage /> : children}</Suspense>
    </>
  );
}
