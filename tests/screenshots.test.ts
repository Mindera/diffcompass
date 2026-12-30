import { afterEach, expect, test } from "bun:test";
import { access, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importReviewScreenshots, MAX_VISUAL_BYTES } from "../src/screenshots.ts";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

test("screenshot imports are session-owned and a failed batch leaves no partial copies", async () => {
  const directory = await mkdtemp(join(tmpdir(), "diffcompass-screenshots-"));
  directories.push(directory);
  const valid = join(directory, "built.png");
  const invalid = join(directory, "not-an-image.txt");
  const stateFile = join(directory, "session.json");
  await writeFile(valid, Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0]));
  await writeFile(invalid, "plain text");

  await expect(importReviewScreenshots([valid, invalid], stateFile)).rejects.toThrow("Unsupported media format");
  expect(await readdir(`${stateFile}.assets/screenshots`)).toEqual([]);

  const imported = await importReviewScreenshots([valid], stateFile);
  expect(imported).toHaveLength(1);
  expect(imported[0]).toMatchObject({ name: "built.png", mimeType: "image/png", size: 9 });
  await expect(access(join(`${stateFile}.assets/screenshots`, imported[0]!.fileName))).resolves.toBeNull();
});

test("MP4 evidence is accepted as review media", async () => {
  const directory = await mkdtemp(join(tmpdir(), "diffcompass-media-"));
  directories.push(directory);
  const source = join(directory, "walkthrough.mp4");
  const stateFile = join(directory, "session.json");
  await writeFile(source, Uint8Array.from([0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0]));
  const imported = await importReviewScreenshots([source], stateFile);
  expect(imported[0]).toMatchObject({ name: "walkthrough.mp4", mimeType: "video/mp4", size: 16 });
});

test("visual media uses a cumulative byte budget and rolls back a partial batch", async () => {
  const directory = await mkdtemp(join(tmpdir(), "visual-budget-"));
  directories.push(directory);
  const source = join(directory, "test.png");
  const stateFile = join(directory, "session.json");
  await writeFile(source, Uint8Array.from([137,80,78,71,13,10,26,10,0]));
  const [seed] = await importReviewScreenshots([source], stateFile);
  // Simulate the space already used without allocating gigabytes of fixtures.
  const existing = [{ ...seed, size:MAX_VISUAL_BYTES - seed.size }];
  await expect(importReviewScreenshots([source,source],stateFile,existing,true)).rejects.toThrow("6 GiB");
  expect(await readdir(stateFile + ".assets/screenshots")).toEqual([seed.fileName]);
  expect(await importReviewScreenshots([source],stateFile,existing,true)).toHaveLength(2);
  await expect(importReviewScreenshots(Array(13).fill(source),stateFile)).rejects.toThrow("at most 12");
});
