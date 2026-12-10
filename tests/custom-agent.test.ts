import { expect, test } from "bun:test";
import { CUSTOM_AGENT_COMMAND_ENV, customAgentCommand, parseCommandLine } from "../src/custom-agent.ts";

test("parses a command line into an argument vector without a shell", () => {
  expect(parseCommandLine(`grok --prompt-stdin --name "my agent" 'a b' c\\ d ""`)).toEqual([
    "grok", "--prompt-stdin", "--name", "my agent", "a b", "c d", "",
  ]);
  expect(() => parseCommandLine('grok "unterminated')).toThrow("unterminated");
});

test("custom agent command is read from the environment", () => {
  expect(customAgentCommand({})).toBeUndefined();
  expect(customAgentCommand({ [CUSTOM_AGENT_COMMAND_ENV]: "  " })).toBeUndefined();
  expect(customAgentCommand({ [CUSTOM_AGENT_COMMAND_ENV]: "grok -p" })).toEqual(["grok", "-p"]);
});
