import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
// @ts-expect-error Bun embeds the release notes as text in the binary.
import roadmap from "../ROADMAP.md" with { type: "text" };
import packageJson from "../package.json" with { type: "json" };
import { previousInstalledVersion } from "./install-lifecycle.ts";
import { isNewerVersion } from "./update.ts";

const version = packageJson.version;
const releasePattern = /^\d+\.\d+\.\d+$/;

// Only published sections and their Markdown list items belong in the app.
export function releaseNotes(source: string, current: string, since?: string) {
  return source.split(/^## /m).flatMap(section => {
    const match = /^Released in v(\d+\.\d+\.\d+)\s*$/m.exec(section.split("\n",1)[0]!);
    if (!match) return [];
    const tag = match[1]!;
    if (isNewerVersion(tag,current) || (since && !isNewerVersion(tag,since))) return [];
    const changes = Array.from(section.matchAll(/^- (.+(?:\r?\n[ \t]+.+)*)/gm), item =>
      item[1]!.replace(/\s+/g," ").replace(/\[([^\]]+)\]\([^)]+\)/g,"$1").trim()
    ).filter(Boolean);
    return changes.length ? [{version:tag,changes}] : [];
  }).sort((a,b) => isNewerVersion(a.version,b.version) ? -1 : isNewerVersion(b.version,a.version) ? 1 : 0);
}

export const releaseHistory = releaseNotes(String(roadmap),version);

// Exclusive creation elects one visible review even across separate CLI processes.
// Keep the highest opened version across rollbacks and older, still-running servers.
export async function firstLaunch(directory:string, current = version) {
  if (!releasePattern.test(current)) return;
  const path = join(directory,".release-views");
  await mkdir(path,{recursive:true,mode:0o700});
  const opened = (await readdir(path)).filter(name => releasePattern.test(name));
  if (opened.some(name => !isNewerVersion(current,name))) return;
  const since = opened.length
    ? opened.reduce((a,b) => isNewerVersion(a,b) ? a : b)
    : await previousInstalledVersion(current);
  try {
    await writeFile(join(path,current),"",{flag:"wx",mode:0o600});
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return;
    throw error;
  }
  if (since && releasePattern.test(since) && isNewerVersion(current,since)) return since;
}
