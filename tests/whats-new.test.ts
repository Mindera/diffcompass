import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import packageJson from "../package.json" with { type:"json" };
import { firstLaunch, releaseHistory, releaseNotes } from "../src/whats-new.ts";
import { previousInstalledVersion } from "../src/install-lifecycle.ts";

test("the packaged version has user-facing release bullets in ROADMAP.md", () => {
  expect(releaseHistory[0]?.version).toBe(packageJson.version);
  expect(new Set(releaseHistory.map(entry => entry.version)).size).toBe(releaseHistory.length);
});

test("notes include skipped releases newest first and exclude future changes and other sections", () => {
  const notes = releaseNotes(`## Released in v2.9.0
- Earlier
## Released in v2.9.1
- Fix [feedback](docs/example.md)
  on phones.
## Released in v2.10.0
- New
## In progress
- Never show
## Released in v3.0.0
- Future`,"2.10.0","2.9.0");
  expect(notes).toEqual([{version:"2.10.0",changes:["New"]},{version:"2.9.1",changes:["Fix feedback on phones."]}]);
});

test("fresh installs stay quiet and only one review presents an upgrade even across rollback", async () => {
  const dir = await mkdtemp(join(tmpdir(),"dc-launch-"));
  try {
    expect(await firstLaunch(dir,"2.7.0")).toBeUndefined();
    const results = await Promise.all(Array.from({length:8},() => firstLaunch(dir,"2.9.0")));
    expect(results.filter(Boolean)).toEqual(["2.7.0"]);
    expect(await firstLaunch(dir,"2.8.1")).toBeUndefined();
    expect(await firstLaunch(dir,"2.9.0")).toBeUndefined();
    expect(await firstLaunch(dir,"2.10.0")).toBe("2.9.0");
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test("managed installations can migrate from the previous installer history", async () => {
  const dir = await mkdtemp(join(tmpdir(),"dc-history-"));
  try {
    await writeFile(join(dir,"history"),"2.7.0\r\n2.8.1\r\n");
    expect(await previousInstalledVersion("2.8.1",join(dir,"2.8.1","bin","diffcompass.exe"))).toBe("2.7.0");
    expect(await previousInstalledVersion("2.8.1",join(dir,"2.8.1","bin","bun"))).toBeUndefined();
  } finally { await rm(dir,{recursive:true,force:true}); }
});
