/** Opens the browser's file picker. Resolves with nothing when the person cancels. */
export function pickFilesWithInput(options: {
  accept: readonly string[];
  multiple?: boolean;
}): Promise<{ name: string; content: Blob }[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = options.accept.join(",");
    input.multiple = options.multiple ?? false;
    input.onchange = () => {
      resolve(Array.from(input.files ?? [], (f) => ({ name: f.name, content: f })));
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Hands a file to the browser's download. The browser doesn't say whether it was kept. */
export function downloadFile(name: string, content: Blob): void {
  const url = URL.createObjectURL(content);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
