export function browserCommand(reviewUrl: string, platform = process.platform): string[] {
  return platform === "darwin"
    ? ["open", reviewUrl]
    : platform === "win32"
      ? ["cmd", "/c", "start", "", reviewUrl]
      : ["xdg-open", reviewUrl];
}

export async function prepareAndOpenReviewPage(
  briefing: Promise<unknown> | undefined,
  reviewUrl: string,
  options: {
    platform?: NodeJS.Platform;
    open?: (command: string[]) => void;
    afterOpenAttempt?: () => void;
    reportError?: (message: string) => void;
  } = {},
): Promise<boolean> {
  const reportError = options.reportError ?? console.error;
  try {
    await briefing;
  } catch (error) {
    reportError(`Could not prepare the briefing: ${error instanceof Error ? error.message : String(error)}`);
    reportError("The browser was not opened because the briefing is not ready. Inspect the running review URL or retry preparation after resolving the error.");
    return false;
  }

  try {
    const command = browserCommand(reviewUrl, options.platform);
    (options.open ?? ((argv) => {
      Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    }))(command);
    return true;
  } catch (error) {
    reportError(`Could not open the browser automatically: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  } finally {
    options.afterOpenAttempt?.();
  }
}
