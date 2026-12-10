export const CUSTOM_AGENT_COMMAND_ENV = "DIFFCOMPASS_CUSTOM_AGENT_COMMAND";
export const CUSTOM_AGENT_LABEL_ENV = "DIFFCOMPASS_CUSTOM_AGENT_LABEL";

// Splits a command line into an argument vector without invoking a shell.
// Supports single quotes, double quotes, and backslash escapes outside single quotes.
export function parseCommandLine(value: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: "'" | '"' | undefined;
  let started = false;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]!;
    if (quote === "'") {
      if (char === "'") quote = undefined;
      else current += char;
    } else if (char === "\\" && index + 1 < value.length) {
      index += 1;
      current += value[index];
      started = true;
    } else if (quote === '"') {
      if (char === '"') quote = undefined;
      else current += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started || current) args.push(current);
      current = "";
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (quote) throw new Error(`${CUSTOM_AGENT_COMMAND_ENV} has an unterminated quote.`);
  if (started || current) args.push(current);
  return args;
}

export function customAgentCommand(env: Record<string, string | undefined> = process.env): string[] | undefined {
  const raw = env[CUSTOM_AGENT_COMMAND_ENV]?.trim();
  if (!raw) return undefined;
  const command = parseCommandLine(raw);
  return command.length > 0 ? command : undefined;
}

export function customAgentLabel(env: Record<string, string | undefined> = process.env): string {
  return env[CUSTOM_AGENT_LABEL_ENV]?.trim() || "Custom agent";
}
