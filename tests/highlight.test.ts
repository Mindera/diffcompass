import { expect, test } from "bun:test";
import { canUseShebang, highlightGroups, languageForPath, shebangLanguage } from "../src/highlight.ts";

test("detects common repository languages and falls back without loading remote assets", () => {
  expect(languageForPath("shared/src/App.kt")).toBe("kotlin");
  expect(languageForPath("ios/App.swift")).toBe("swift");
  expect(languageForPath("Dockerfile.debug")).toBe("dockerfile");
  expect(languageForPath("app/views/users/index.html.erb")).toBe("erb");
  expect(languageForPath("unknown.extension")).toBe("markdown");
});

test("only the interpreter on the first line identifies an extensionless script", () => {
  expect(canUseShebang("tools.v2/bin/orch")).toBe(true);
  for (const path of ["tools/main.ts", "notes.txt", "Dockerfile", "Makefile.debug"]) {
    expect(canUseShebang(path)).toBe(false);
  }
  expect(shebangLanguage("#!/usr/bin/env node\nimport fs from 'node:fs';")).toBe("javascript");
  expect(shebangLanguage("#! /opt/local/bin/node --no-warnings")).toBe("javascript");
  expect(shebangLanguage("\uFEFF#!/usr/bin/env -S node --no-warnings\r\n")).toBe("javascript");
  expect(shebangLanguage("#!/usr/bin/python3.12 -u")).toBe("python");
  expect(shebangLanguage("#!/usr/bin/env ruby")).toBe("ruby");
  expect(shebangLanguage("#!/bin/sh # invoke node later")).toBe("shellscript");
  for (const text of ["", "plain text\n#!/usr/bin/env node", "#!\nnode", "#!/usr/bin/env node-helper", "#!/bin/echo node"]) {
    expect(shebangLanguage(text)).toBeUndefined();
  }
});

test("highlights both the markup and the embedded Ruby in ERB templates", async () => {
  const [result] = await highlightGroups([{
    id: "view",
    path: "app/views/users/index.html.erb",
    lines: ["<p><% if user.admin? %>", "  <%= link_to \"Edit\", user %>", "<% end %></p>"],
  }]);
  const tokens = result!.lines.flat();
  const tag = tokens.find((token) => token.content === "p");
  const keyword = tokens.find((token) => token.content.trim() === "if");
  const string = tokens.find((token) => token.content.includes("Edit"));
  expect(tag).toMatchObject({ light: "22863a", dark: "85e89d" });
  expect(keyword).toMatchObject({ light: "d73a49", dark: "f97583" });
  expect(string).toMatchObject({ light: "032f62", dark: "9ecbff" });
});

test("returns escaped-by-construction token data with both local themes", async () => {
  const [result] = await highlightGroups([{ id: "app", path: "app.ts", lines: ["const value = '<script>';", "return value;"] }]);
  expect(result?.id).toBe("app");
  expect(result?.lines).toHaveLength(2);
  const tokens = result!.lines.flat();
  expect(tokens.map((token) => token.content).join(""))
    .toBe("const value = '<script>';return value;");
  expect(tokens.every((token) => /^[0-9a-f]{6}$/.test(token.light) && /^[0-9a-f]{6}$/.test(token.dark))).toBe(true);
  expect(tokens.some((token) => token.content.includes("<script>"))).toBe(true);
  const keyword = tokens.find((token) => token.content === "const");
  const string = tokens.find((token) => token.content.includes("<script>"));
  expect(keyword).toMatchObject({ light: "d73a49", dark: "f97583" });
  expect(string).toMatchObject({ light: "032f62", dark: "9ecbff" });

  const [alternate] = await highlightGroups([{ id: "app", path: "app.ts", lines: ["const value = 'text';"] }], "diffcompass");
  expect(alternate!.lines[0]!.find((token) => token.content === "const"))
    .toMatchObject({ light: "cf222e", dark: "c792ea" });

  const catppuccinSignatures = new Set<string>();
  for (const theme of ["catppuccin-frappe", "catppuccin-macchiato", "catppuccin-mocha"] as const) {
    const [catppuccin] = await highlightGroups([{ id: theme, path: "app.ts", lines: ["const value = 'text';"] }], theme);
    const catppuccinTokens = catppuccin!.lines[0]!;
    expect(catppuccinTokens.every((token) => /^[0-9a-f]{6}$/.test(token.light) && /^[0-9a-f]{6}$/.test(token.dark))).toBe(true);
    expect(catppuccinTokens.every((token) => token.light === token.dark)).toBe(true);
    catppuccinSignatures.add(catppuccinTokens.map((token) => token.dark).join(","));
  }
  expect(catppuccinSignatures.size).toBe(3);
});
