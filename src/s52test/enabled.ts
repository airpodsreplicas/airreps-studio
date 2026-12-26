/**
 * Whether this is the build for the volunteers who try the iOS 27 fix on S52 earbuds, made with
 * `VITE_S52_TEST=1`. In every other build this is `false` while the build runs, so all that
 * stands behind it is left out, this whole folder included.
 *
 * `typeof`, because the scripts in `scripts/` load some of the same code without Vite.
 */
export const S52_TEST: boolean = typeof __S52_TEST__ !== "undefined" && __S52_TEST__;
