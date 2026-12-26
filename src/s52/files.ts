/**
 * The two packages of the guided page, one for each earbud, and nothing else. They are the maker's
 * `.128` firmware with the iOS 27 fix. The tuning of an earbud is in its package, so they differ.
 */
export interface TestFile {
  name: string;
  size: number;
  /** Of the whole file. */
  sha256: string;
  /** Of everything after the first 256 bytes, which is what the earbuds check themselves. */
  payloadSha256: string;
  version: string;
}

/** Its place in the catalog, where both packages are one build. */
export const BUILD_ID = "s52-52.128-ios27-tester";

export type Side = "left" | "right";
export type Pair<T> = Record<Side, T>;
export const SIDES: readonly Side[] = ["left", "right"];

export const TEST_FILES: Pair<TestFile> = {
  left: {
    name: "S52_V130.6.52.128_ios27_TEST1_L_fota.bin",
    size: 779250,
    sha256: "ca3fd4a5e504b65ea1a3db485e3632c0bc3298e357dec60345066525e2cb4a5e",
    payloadSha256: "ef100cf8419495fc199467a852fd1449aea9eaf075bc187faffd35603fc88590",
    version: "V130.6.52.128_L.TST1",
  },
  right: {
    name: "S52_V130.6.52.128_ios27_TEST1_R_fota.bin",
    size: 779249,
    sha256: "d5458e36ef2360036e6356e142aa6cce753868f64d5c7bd272ef7bfef41f04c8",
    payloadSha256: "92e32e27f399bf7c3c28a9e87f0f595c0e7762d72b90764628953ea96eee836f",
    version: "V130.6.52.128_R.TST1",
  },
};

/** What the earbuds report once the test version is installed. The maker's own one says the same. */
export const TEST_VERSION = "130.6.52.128";

/** The versions this was worked out for. */
export const KNOWN_VERSIONS: readonly string[] = ["130.6.52.29", TEST_VERSION];

/** The part of the flash one package takes up: 191 sectors of 4 KB. */
export const PACKAGE_SPACE = 0xbf000;

export const fileAddress = ({ name, sha256 }: TestFile) => `./firmware/${name}?v=${sha256.slice(0, 8)}`;
