import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { TEXT } from "./texts";

const files = fs
  .readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith("s52test/"));
const code = (file: string) => fs.readFileSync(`src/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");

describe("the S52 test and the rest of Studio", () => {
  it("meet in four places, all of them behind the switch", () => {
    const users = files.filter((f) => /from "[^"]*s52test\//.test(code(f)));
    expect(users.sort()).toEqual(["App.tsx", "lib/fota.ts", "lib/soundRestore.ts", "navigation.ts"]);
    for (const file of users) {
      const text = code(file);
      const names = [...text.matchAll(/import \{([^}]*)\} from "[^"]*s52test\/(?!enabled)[^"]*"/g)].flatMap((m) =>
        m[1].split(",").map((name) => name.trim()).filter((name) => name && !name.startsWith("type ")),
      );
      expect(names, file).toHaveLength(1);
      const uses = text.split("\n").filter((line) => line.includes(names[0]) && !line.includes("import "));
      expect(uses, file).toHaveLength(1);
      expect(uses[0], file).toMatch(/\bS52_TEST\b/);
    }
  });

  it("leaves the packages out of the folder that goes into every build", () => {
    expect(fs.readdirSync("public/firmware").filter((name) => /S52.*TEST/i.test(name))).toEqual([]);
  });
});

it("speaks plainly", () => {
  const said: string[] = [];
  const collect = (part: unknown): void => {
    if (typeof part === "string") said.push(part);
    else if (typeof part === "function") said.push(String(part(1, 2, 3)));
    else if (part && typeof part === "object") Object.values(part).forEach(collect);
  };
  collect(TEXT);
  expect(said.length).toBeGreaterThan(80);
  for (const text of said) expect(text).not.toMatch(/[—–!]|\bbuds\b/i);
});
